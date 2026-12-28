import { addFolderCommand, rootsOf } from '../link/roots.js'
import type { MachineAbout, MachineRoot, MachineRootView } from '../link/view.js'
import { notice, type Notice } from '../notice/notice.js'
import { samePath } from '../paths.js'
import { insideRoot, platformOf, type PoolTarget } from './machine-network-options.js'

/** One folder in two spellings, compared the way the machine writes its paths. */
export const sameFolder = (a: string, b: string): boolean => samePath(a, b, platformOf(a))

/**
 * The refusal of a folder inside none of the machine's folders of projects (BTN-2126), with the command that adds it
 * there; `undefined` — it is inside one. A machine older than the list tells no command. The hub compares spellings
 * only: a link inside a folder of projects that leads out of it is refused by the machine (`refusalOf`).
 */
export function outsideRoots(folder: string, target: PoolTarget): Notice | undefined {
  if ([...target.roots, ...(target.real ?? [])].some((root) => insideRoot(folder, root))) return undefined
  return notice('pool.outside', { folder, root: target.roots.join(', '), ...(target.cli !== undefined && { command: addFolderCommand(target.cli, folder) }) })
}

/** The machine's folders of projects with the projects in each, for its page; `holds` — those that keep it in the list. */
export function rootsInside(about: Pick<MachineAbout, 'root' | 'roots'>, projects: Array<{ project: string; folder: string }>): MachineRootView[] {
  const roots = rootsOf(about)
  const main = about.root
  const lies = (folder: string, root: MachineRoot): boolean => insideRoot(folder, root.folder) || (root.real !== undefined && insideRoot(folder, root.real))
  return roots.map((root) => {
    const inside = projects.filter(({ folder }) => lies(folder, root))
    const elsewhere = roots.filter((other) => other !== root)
    return {
      ...root,
      ...(main !== null && sameFolder(root.folder, main) && { main: true as const }),
      projects: inside.map(({ project }) => project),
      holds: inside.filter(({ folder }) => !elsewhere.some((other) => lies(folder, other))).map(({ project }) => project),
    }
  })
}
