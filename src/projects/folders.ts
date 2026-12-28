/**
 * Folders of the rail (BTN-2660, `docs/web/rail.md`): projects that stand together in one place of the projects' order,
 * so of the queue too. Shared with the page, which shows a move at once.
 */
import { orderProjects } from './order.js'

export interface ProjectFolder {
  id: string
  name: string | null
  projects: string[]
}

export const FOLDER_NAME_LENGTH = 80

/** A place of a list of projects: one of them, or a folder of them. */
export type Entry = string | ProjectFolder

export type Move =
  /** A project or a whole folder takes another place of the list. */
  | { kind: 'entry'; from: number; to: number }
  /** A project goes into the folder at `target`, or makes one with the project there. */
  | { kind: 'into'; project: string; target: number }
  /** A project leaves its folder for the place `to` of the list. */
  | { kind: 'out'; project: string; to: number }
  | { kind: 'inside'; folder: string; from: number; to: number }
  | { kind: 'name'; folder: string; name: string | null }

/** The folders the known projects allow: each project in one at most, a folder of fewer than two is none; the members as `order` has them. */
export function keptFolders(folders: readonly ProjectFolder[], order: readonly string[]): ProjectFolder[] {
  const free = new Set(order)
  return folders.flatMap((folder) => {
    const members = new Set(folder.projects.filter((project) => free.has(project)))
    if (members.size < 2) return []
    for (const project of members) free.delete(project)
    return [{ ...folder, projects: order.filter((project) => members.has(project)) }]
  })
}

/** The places of `order`: a folder stands where its first project does. */
export function entriesOf(order: readonly string[], folders: readonly ProjectFolder[]): Entry[] {
  const byProject = new Map(keptFolders(folders, order).flatMap((folder) => folder.projects.map((project) => [project, folder] as const)))
  return order.flatMap((project): Entry[] => {
    const folder = byProject.get(project)
    if (folder === undefined) return [project]
    return folder.projects[0] === project ? [folder] : []
  })
}

export const idsOf = (entries: readonly Entry[]): string[] => entries.flatMap((entry) => (typeof entry === 'string' ? [entry] : entry.projects))

/** Every project in the saved order, each folder's ones together. */
export function railOrder(saved: readonly string[], folders: readonly ProjectFolder[], projects: readonly string[]): string[] {
  return idsOf(entriesOf(orderProjects(saved, projects), folders))
}

/** The state's projects and folders: `folders` is left out while there is none. */
export function folderedProjects(saved: readonly string[], folders: readonly ProjectFolder[], known: readonly string[]): { projects: string[]; folders?: ProjectFolder[] } {
  const projects = railOrder(saved, folders, known)
  const kept = keptFolders(folders, projects)
  return { projects, ...(kept.length > 0 && { folders: kept }) }
}

function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item!)
  return next
}

/** A folder left with one project is that project; with none it is gone. */
const settled = (entries: readonly Entry[]): Entry[] => entries.flatMap((entry) => (typeof entry === 'string' || entry.projects.length > 1 ? [entry] : entry.projects))

const without = (entry: Entry, project: string): Entry =>
  typeof entry === 'string' || !entry.projects.includes(project) ? entry : { ...entry, projects: entry.projects.filter((each) => each !== project) }

/** The list after a move; `newId` names a folder the move makes. */
export function applyMove(entries: readonly Entry[], move: Move, newId: string): Entry[] {
  switch (move.kind) {
    case 'entry':
      return moved(entries, move.from, move.to)
    case 'inside':
      return entries.map((entry) => (typeof entry === 'string' || entry.id !== move.folder ? entry : { ...entry, projects: moved(entry.projects, move.from, move.to) }))
    case 'name':
      return entries.map((entry) => (typeof entry === 'string' || entry.id !== move.folder ? entry : { ...entry, name: move.name }))
    case 'out': {
      const next = entries.map((entry) => without(entry, move.project))
      next.splice(move.to, 0, move.project)
      return settled(next)
    }
    case 'into': {
      const target = entries[move.target]!
      const next = entries.map((entry, at): Entry | null => {
        if (at === move.target) {
          if (typeof target === 'string') return { id: newId, name: null, projects: [target, move.project] }
          return target.projects.includes(move.project) ? target : { ...target, projects: [...target.projects, move.project] }
        }
        return entry === move.project ? null : without(entry, move.project)
      })
      return settled(next.filter((entry) => entry !== null))
    }
  }
}
