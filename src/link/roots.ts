import type { MachineAbout, MachineRoot } from './view.js'

/** What a machine tells of its folders of projects after each change of them (BTN-2126); the report of a handshake has it too. */
export const ROOTS_EVENT = 'machine.roots'

export interface RootsView {
  /** The main folder; `null` — the machine has none. */
  root: string | null
  /** Every folder, in the order they were added. */
  roots: MachineRoot[]
}

/** The folders of projects a machine's report names: the list, or the one folder a machine older than it tells. */
export function rootsOf(about: Pick<MachineAbout, 'root' | 'roots'> | null | undefined): MachineRoot[] {
  return about?.roots ?? (typeof about?.root === 'string' ? [{ folder: about.root }] : [])
}

export function isRoots(value: unknown): value is MachineRoot[] {
  return Array.isArray(value) && value.every((root: unknown) => {
    const { folder, missing, real } = (root ?? {}) as Record<string, unknown>
    return typeof folder === 'string' && folder !== '' && (missing === undefined || missing === true) && (real === undefined || (typeof real === 'string' && real !== ''))
  })
}

export function isRootsView(value: unknown): value is RootsView {
  const { root, roots } = (value ?? {}) as Record<string, unknown>
  return (root === null || typeof root === 'string') && isRoots(roots)
}

/** Whether a path is a Windows one, by its drive or its share: the hub reads a machine's paths, not its own. */
export const isWindowsPath = (path: string): boolean => /^[a-zA-Z]:([\\/]|$)/.test(path) || path.startsWith('\\\\')

/**
 * A path as a person pastes it into the machine's terminal. Windows: double quotes, which cmd and PowerShell both take,
 * and no trailing backslash, which would escape the closing quote; a bare drive root goes unquoted for the same reason.
 * Elsewhere a path of plain characters stays as it is and any other goes into single quotes.
 */
export function shellPath(path: string): string {
  if (isWindowsPath(path)) {
    const trimmed = path.replace(/[\\/]+$/, '')
    return /^[a-zA-Z]:$/.test(trimmed) ? `${trimmed}\\` : `"${trimmed}"`
  }
  return /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`
}

/** The command a person runs on the machine to add a folder of projects; `cli` — how Even Keel is run there (`MachineAbout.cli`). */
export const addFolderCommand = (cli: string, folder: string): string => `${cli} folders add ${shellPath(folder)}`
