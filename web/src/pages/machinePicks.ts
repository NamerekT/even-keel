import { rootsOf } from '../../../src/link/roots.js'
import type { MachineRoot } from '../../../src/link/view.js'
import type { DraftMachine, FolderProbe, MachineCard, MachineView, ProjectDraft, SourceRead } from '../../../src/state.js'
import { cloneTyped, type WizardFields } from './projectWizard.js'

/** A project's folder on a machine elsewhere as its field has it (BTN-1297, BTN-1298). */
export interface FolderPick {
  /** The folder's name in the machine's folder of projects; blank — the hub's folder name. */
  folder: string
  /** "Another folder…": `path` is the folder's full path on the machine instead. */
  other: boolean
  path: string
  /** The machine's folder of projects `folder` is in, where it has several (BTN-2126); absent — its main one. */
  root?: string
}

export const NEW_FOLDER: FolderPick = { folder: '', other: false, path: '' }

/** A machine's row of the wizard's block "Machines" (BTN-1297); kept as typed while it is unticked. */
export interface MachinePick extends FolderPick {
  on: boolean
}

export const NEW_PICK: MachinePick = { on: false, ...NEW_FOLDER }

/** A machine of the hub as the block lists it: its card with the system and the folder of projects it reported. */
export interface WizardMachine {
  id: string
  name: string
  color: string
  own: boolean
  online: boolean
  offlineSince: number | null
  /** `process.platform` and its release; `null` — not reported. */
  os: string | null
  /** The machine's main folder of projects; the hub's is not asked: its folder is the wizard's own. */
  root: string | null
  /** All of them (BTN-2126); absent — a machine older than the list, or the hub. */
  roots?: MachineRoot[]
  /** The agents it has a signed-in account of. */
  agents: string[]
}

/** The hub first, then each joined machine, from the header's cards and the machines' reports; the hub's system is the page's. */
export function wizardMachines(cards: MachineCard[], views: MachineView[], platform: string): WizardMachine[] {
  const rows = cards.map((card): WizardMachine => {
    const about = card.own ? null : (views.find((each) => each.id === card.id)?.about ?? null)
    return {
      id: card.id,
      name: card.name,
      color: card.color,
      own: card.own,
      online: card.own || card.online,
      offlineSince: card.offlineSince,
      os: card.own ? platform : (about?.os ?? null),
      root: about?.root ?? null,
      ...(about?.roots !== undefined && { roots: about.roots }),
      agents: card.agents,
    }
  })
  return [...rows.filter((each) => each.own), ...rows.filter((each) => !each.own)]
}

/** The block shows for a git project on a hub with a machine elsewhere; else the hub's folder line stands alone. */
export const blockShown = (fields: Pick<WizardFields, 'git'>, machines: WizardMachine[]): boolean => fields.git && machines.some((each) => !each.own)

/**
 * The remote a machine elsewhere takes the project through: the address typed, or the remote of a checkout already
 * there; blank — a new folder or a checkout without one, which is sent to a git server first (BTN-2728); `null` —
 * without git, or the folder is not read yet.
 */
export function remoteOf(fields: Pick<WizardFields, 'git' | 'target'>, read: SourceRead | null): string | null {
  if (!fields.git) return null
  if (cloneTyped(fields)) return fields.target.trim() || null
  if (read === null || read.as === 'clone') return null
  return read.as === 'existing' ? (read.remote?.url ?? '') : ''
}

/** Whether a machine's row can be picked, and why not. */
export type RowState = 'open' | 'offline' | 'noRoot'

export function rowState(machine: WizardMachine): RowState {
  if (machine.own) return 'open'
  if (!machine.online) return 'offline'
  return machine.root === null ? 'noRoot' : 'open'
}

/**
 * The project's main machine (BTN-2092): the one picked under "Machine" while it is listed and open, else the hub. The
 * pick itself is kept: a machine back online is the main one again.
 */
export function mainOf(fields: Pick<WizardFields, 'git' | 'main'>, machines: WizardMachine[]): WizardMachine | undefined {
  const hub = machines.find((each) => each.own)
  if (!blockShown(fields, machines)) return hub
  const picked = machines.find((each) => each.id === fields.main && !each.own)
  return picked !== undefined && rowState(picked) === 'open' ? picked : hub
}

/** The draft's `main`: the machine elsewhere the project lives on; blank — the hub. */
export function mainId(fields: Pick<WizardFields, 'git' | 'main'>, machines: WizardMachine[]): string {
  const main = mainOf(fields, machines)
  return main === undefined || main.own ? '' : main.id
}

/** "Also on machines" shows once the folder is read: the other machines take the project from a git server. */
export const alsoShown = (fields: Pick<WizardFields, 'git'>, machines: WizardMachine[], remote: string | null): boolean => remote !== null && blockShown(fields, machines)

/** The machines "Also on machines" lists: all but the main one, the hub among them while it is not the main one. */
export const alsoMachines = (fields: Pick<WizardFields, 'git' | 'main'>, machines: WizardMachine[]): WizardMachine[] => {
  const main = mainOf(fields, machines)
  return machines.filter((each) => each.id !== main?.id)
}

/** The hub ticked in "Also on machines" under a main machine elsewhere: it runs the project too (`here`). */
export function hubAlso(fields: Pick<WizardFields, 'git' | 'main' | 'machines'>, machines: WizardMachine[], remote: string | null): boolean {
  if (!alsoShown(fields, machines, remote)) return false
  const hub = alsoMachines(fields, machines).find((each) => each.own)
  return hub !== undefined && fields.machines[hub.id]?.on === true
}

/** A path's last folder: the name a project's folder takes on a machine elsewhere when none is typed. */
export const lastFolder = (path: string): string => path.split(/[\\/]/).filter((part) => part !== '').pop() ?? ''

/** A root written with backslashes, or a bare drive (`D:`), joins with backslashes; `D:/Projects` keeps its slashes. */
export const separatorOf = (root: string): string => (root.includes('\\') || /^[A-Za-z]:$/.test(root) ? '\\' : '/')

/** A name, slashes and all, under a machine's folder of projects, in that machine's way of writing paths. */
export function joinOnMachine(root: string, name: string): string {
  const separator = separatorOf(root)
  const parts = name.split(/[\\/]/).filter((part) => part !== '')
  return [root.replace(/[\\/]+$/, ''), ...parts].join(separator)
}

/** A machine's folders of projects as it reported them: the main one and, from a machine that has the list, all of them. */
export type FolderPlace = Pick<WizardMachine, 'root' | 'roots'>

/** The folders of projects a project can be cloned into now (BTN-2126): those on the machine's disk. */
export const presentRoots = (machine: FolderPlace): string[] => rootsOf(machine).flatMap((each) => (each.missing === true ? [] : [each.folder]))

/** The folder of projects a clone goes into: the one picked, else the main one, else the first that is there. */
export function pickedRoot(machine: FolderPlace, picked?: string): string | null {
  const present = presentRoots(machine)
  if (picked !== undefined && present.includes(picked)) return picked
  if (machine.root !== null && present.includes(machine.root)) return machine.root
  return present[0] ?? machine.root
}

/** The draft's `mainRoot`: the folder picked on a main machine elsewhere; blank — its main one, which it takes itself. */
export function mainRootOf(fields: Pick<WizardFields, 'git' | 'main' | 'mainRoot'>, machines: WizardMachine[]): string {
  const main = mainOf(fields, machines)
  if (main === undefined || main.own) return ''
  const root = pickedRoot(main, fields.mainRoot)
  return root === main.root ? '' : (root ?? '')
}

/** The folder's full path on the machine; `null` — not known yet (another folder blank, or no name to take). */
export function machineFolder(pick: FolderPick, machine: FolderPlace, hubName: string): string | null {
  const root = pickedRoot(machine, pick.root)
  if (pick.other || root === null) return pick.path.trim() || null
  const name = pick.folder.trim() || hubName
  return name === '' ? null : joinOnMachine(root, name)
}

/** The folder holds "Add" or "Connect": a full path asked for and left blank, or something else there. */
export const folderBlocked = (pick: FolderPick, machine: Pick<WizardMachine, 'root'>, probe: FolderProbe | undefined): boolean =>
  ((pick.other || machine.root === null) && pick.path.trim() === '') || probe?.state === 'taken'

/** The machines elsewhere ticked in "Also on machines" that can take the project now; the hub's tick is `hubAlso`. */
export function pickedMachines(fields: Pick<WizardFields, 'git' | 'main' | 'machines'>, machines: WizardMachine[], remote: string | null): WizardMachine[] {
  if (!alsoShown(fields, machines, remote)) return []
  return alsoMachines(fields, machines).filter((machine) => !machine.own && fields.machines[machine.id]?.on === true && rowState(machine) === 'open')
}

/**
 * What the draft adds of the block: each machine ticked in "Also on machines" with its folder, and the hub's tick as
 * `here` under a main machine elsewhere, which leaves the hub off unless it is ticked (BTN-2091). The main machine
 * goes through `draftOfFields` (`main`): the check reads the field there.
 */
export function machinesDraft(fields: Pick<WizardFields, 'git' | 'main' | 'machines'>, machines: WizardMachine[], remote: string | null, hubName: string): Pick<ProjectDraft, 'machines' | 'here'> {
  const list = pickedMachines(fields, machines, remote).map((machine): DraftMachine => {
    const folder = machineFolder(fields.machines[machine.id]!, machine, hubName)
    return folder === null ? { machine: machine.id } : { machine: machine.id, folder }
  })
  return { ...(list.length > 0 && { machines: list }), ...(hubAlso(fields, machines, remote) && { here: true }) }
}

/**
 * The first ticked machine whose folder holds "Add": blank or taken. `own` — the path is just blank; else the machine
 * refused the folder and says why under it.
 */
export function blockedMachine(
  fields: Pick<WizardFields, 'git' | 'main' | 'machines'>,
  machines: WizardMachine[],
  remote: string | null,
  probes: Record<string, FolderProbe | undefined>,
): { id: string; own: boolean } | null {
  const bad = pickedMachines(fields, machines, remote).find((machine) => folderBlocked(fields.machines[machine.id]!, machine, probes[machine.id]))
  return bad === undefined ? null : { id: bad.id, own: probes[bad.id]?.state !== 'taken' }
}

/** A ticked machine's folder is still being asked about. */
export const probingMachines = (
  fields: Pick<WizardFields, 'git' | 'main' | 'machines'>,
  machines: WizardMachine[],
  remote: string | null,
  hubName: string,
  probes: Record<string, FolderProbe | undefined>,
): boolean => pickedMachines(fields, machines, remote).some((machine) => machineFolder(fields.machines[machine.id]!, machine, hubName) !== null && probes[machine.id] === undefined)
