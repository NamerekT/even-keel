import { resolve } from 'node:path'
import type { RootsView } from '../link/roots.js'
import { askToAdd, type Control } from './control.js'
import { readLinkFile, writeLinkFile } from './join.js'
import type { RootAdded } from './roots.js'

export interface FoldersDeps {
  stateDir: string
  cwd: string
  /** Whether the service of this installation runs: it owns the machine's database. */
  serviceRuns(): Promise<boolean>
  control(): Control | undefined
  /** With the service stopped: adds the folder in the machine's own database. */
  addHere(folder: string): Promise<RootAdded>
}

/** `even-keel folders add <folder>` (BTN-2126): the lines to print, or the reason it refused. */
export async function addFolder(argument: string, deps: FoldersDeps): Promise<string[] | string> {
  if (readLinkFile(deps.stateDir) === undefined) return 'not added: this installation is no machine of a hub, and only a machine has folders of projects (even-keel join <hub address or connection string>)'
  const folder = resolve(deps.cwd, argument)
  const running = await deps.serviceRuns()
  let added: RootAdded
  if (running) {
    const control = deps.control()
    if (control === undefined) return 'not added: the service of this installation is starting, or it runs a version older than this command: try again in a minute, or restart the service'
    try {
      added = await askToAdd(control, folder)
    } catch (error) {
      return `not added: the service of this installation did not answer (${error instanceof Error ? error.message : String(error)}); try again in a minute`
    }
  } else added = await deps.addHere(folder)
  if ('refused' in added) return `not added: there is no folder ${added.folder} on this machine; make it first or check the path`
  if ('inside' in added) {
    return [added.inside === added.folder ? `even-keel: ${added.folder} is a folder of projects of this machine already` : `even-keel: ${added.folder} is available already: it is inside ${added.inside}, a folder of projects of this machine`]
  }
  return [
    `even-keel: ${added.folder} is a folder of projects of this machine now`,
    running ? '  the hub page shows it at once' : '  the hub learns of it when the service starts',
  ]
}

/** Keeps the folders for `even-keel status`, which reads the link file and no database. */
export function keepLinkRoots(stateDir: string, view: RootsView): void {
  const file = readLinkFile(stateDir)
  if (file !== undefined) writeLinkFile(stateDir, { ...file, root: view.root ?? file.root, roots: view.roots })
}
