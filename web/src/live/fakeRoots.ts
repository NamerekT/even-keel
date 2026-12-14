import { addFolderCommand, rootsOf } from '../../../src/link/roots.js'
import type { MachineRoot } from '../../../src/link/view.js'
import { notice, type Notice } from '../../../src/notice/notice.js'
import type { MachineAbout, MachinePage, MachineProject } from '../../../src/state.js'

/** The laptop's second folder of projects in `dev:fake` (BTN-2126): with `?machines=pooled` the project XYZ is in it. */
export const WORK_ROOT = '/srv/work'
/** Its third: on a disk unplugged. */
const GONE_ROOT = '/media/example/archive/projects'

/** The laptop's folders of projects: the main one, one more, one off its disk. */
export const laptopRoots = (root: string): MachineRoot[] => [{ folder: root }, { folder: WORK_ROOT }, { folder: GONE_ROOT, missing: true }]

const inside = (path: string, folder: string): boolean => path.startsWith(`${folder}/`)

/** The folders of a machine elsewhere as its page shows them, what each holds told by the paths, as the service's `rootsInside` does. */
export function fakeRootViews(about: MachineAbout, projects: MachineProject[]): NonNullable<MachinePage['roots']> {
  const roots = rootsOf(about)
  return roots.map((root) => {
    const here = projects.filter(({ folder }) => inside(folder, root.folder))
    return {
      ...root,
      ...(root.folder === about.root && { main: true as const }),
      projects: here.map(({ project }) => project),
      holds: here.filter(({ folder }) => !roots.some((other) => other !== root && inside(folder, other.folder))).map(({ project }) => project),
    }
  })
}

/** "Make main" and "Remove" of the page's card. */
export function rootsAfter(about: MachineAbout, command: 'machines/mainFolder' | 'machines/removeFolder', folder: string): MachineAbout {
  return command === 'machines/mainFolder' ? { ...about, root: folder } : { ...about, roots: rootsOf(about).filter((root) => root.folder !== folder) }
}

/** A path outside every folder of projects of the machine, refused with the command that adds it, unless the machine is too old for one. */
export const outsideRoots = (folder: string, about: MachineAbout | null | undefined): Notice =>
  notice('pool.outside', {
    folder,
    root: rootsOf(about).map((root) => root.folder).join(', '),
    ...(about?.cli !== undefined && { command: addFolderCommand(about.cli, folder) }),
  })
