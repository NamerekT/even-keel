import { realpath, stat } from 'node:fs/promises'
import type { PGlite } from '@electric-sql/pglite'
import { addStoredRoot, DatabaseMachineStore, dropStoredRoot, setMainRoot, storedRoots, type StoredRoot } from '../link/machine-store.js'
import type { FolderMarks } from '../link/machine.js'
import { shellPath, type RootsView } from '../link/roots.js'
import { isInside, samePath, sameSpelling, pathsOf } from '../paths.js'
import type { InstallSource } from '../updates/model.js'

/** How often the machine looks whether its folders of projects are on the disk. */
export const ROOTS_CHECK_MS = 60_000

/** What came of adding a folder: it is in the list, it was available already inside `inside`, or it was refused. */
export type RootAdded =
  | { folder: string; added: true }
  | { folder: string; inside: string }
  | { folder: string; refused: 'relative' | 'missing' }

export interface ProjectRootsDeps {
  db: PGlite
  /** This machine's marks are taken off the folders it gives up. */
  marks?: FolderMarks
  /** The list, the main folder or a folder's presence on the disk changed. */
  changed?: (view: RootsView) => void
  /** Whether the folder is on this machine's disk. */
  exists?: (folder: string) => Promise<boolean>
}

const onDisk = async (folder: string): Promise<boolean> => {
  try {
    return (await stat(folder)).isDirectory()
  } catch {
    return false
  }
}

/** `MachineRoot.real`: where `folder` leads, when that is not how it is written. */
const leadsTo = async (folder: string): Promise<string | undefined> => {
  try {
    const real = await realpath(folder)
    return sameSpelling(real, folder) ? undefined : real
  } catch {
    return undefined
  }
}

/**
 * The folders of projects of this machine (BTN-2126,`docs/machines/link.md`, "The folders of projects"): the hub may
 * put a project into any of them, the main one by default. A folder is added only on the machine itself; the hub may
 * pick the main one and take one off, which gives it nothing more to touch.
 */
export class ProjectRoots {
  private current: RootsView = { root: null, roots: [] }
  private checking: Promise<unknown> = Promise.resolve()
  private readonly exists: (folder: string) => Promise<boolean>

  constructor(private readonly deps: ProjectRootsDeps) {
    this.exists = deps.exists ?? onDisk
  }

  /** As of the last read: a change or a check. */
  get view(): RootsView {
    return this.current
  }

  /** Reads the list and looks for each folder on the disk; a difference from the last read is told (`changed`). */
  check(): Promise<RootsView> {
    // One at a time: a check slowed by a dead disk would put a list read before a change over the one after it.
    const next = this.checking.then(() => this.read())
    this.checking = next.catch(() => {})
    return next
  }

  private async read(): Promise<RootsView> {
    const stored = await storedRoots(this.deps.db)
    const view: RootsView = {
      root: stored.find(({ main }) => main)?.folder ?? null,
      roots: await Promise.all(stored.map(async ({ folder }) => {
        if (!(await this.exists(folder))) return { folder, missing: true as const }
        const real = await leadsTo(folder)
        return { folder, ...(real !== undefined && { real }) }
      })),
    }
    const differs = JSON.stringify(view) !== JSON.stringify(this.current)
    this.current = view
    if (differs) this.deps.changed?.(view)
    return view
  }

  /** The folder has to be there: one made here would turn a typo into a folder of projects. */
  async add(folder: string): Promise<RootAdded> {
    const paths = pathsOf(process.platform)
    if (!paths.isAbsolute(folder)) return { folder, refused: 'relative' }
    const path = paths.resolve(folder)
    if (!(await this.exists(path))) return { folder: path, refused: 'missing' }
    const inside = (await storedRoots(this.deps.db)).find((root) => isInside(path, root.folder))
    if (inside !== undefined) return { folder: path, inside: inside.folder }
    await addStoredRoot(this.deps.db, path)
    await this.check()
    return { folder: path, added: true }
  }

  async setMain(folder: string): Promise<RootsView> {
    const root = await this.listed(folder)
    if (root === undefined) throw new Error(`${folder} is not a folder of projects of this machine`)
    await setMainRoot(this.deps.db, root.folder)
    return this.check()
  }

  /** Takes the folder off the list with what the machine agreed to in it; the disk is not touched. */
  async remove(folder: string): Promise<RootsView> {
    const root = await this.listed(folder)
    if (root === undefined) return this.check()
    if (root.main) throw new Error(`${root.folder} is the main folder of projects of this machine`)
    await dropStoredRoot(this.deps.db, root.folder)
    const left = await storedRoots(this.deps.db)
    const store = new DatabaseMachineStore(this.deps.db)
    const given = (await store.consents()).filter((consent) => isInside(consent.folder, root.folder) && !left.some((other) => isInside(consent.folder, other.folder)))
    for (const consent of given) await store.withdraw(consent.project, consent.folder)
    await this.deps.marks?.release(given.map((consent) => consent.folder))
    return this.check()
  }

  private async listed(folder: string): Promise<StoredRoot | undefined> {
    return (await storedRoots(this.deps.db)).find((root) => samePath(root.folder, folder))
  }
}

/**
 * How Even Keel is run in this machine's terminal: the command npm puts on the PATH, the built file of a checkout, or
 * the machine's service of the Compose template, where the command is on the PATH of the container alone.
 */
export function cliOf(install: { source: InstallSource; root: string; container: boolean }, platform: NodeJS.Platform = process.platform): string {
  if (install.container) return 'docker compose exec machine even-keel'
  if (install.source === 'npm') return 'even-keel'
  return `node ${shellPath(pathsOf(platform).join(install.root, 'dist', 'src', 'cli.js'))}`
}
