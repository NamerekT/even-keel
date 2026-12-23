import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { BrowserRefused } from './engine.js'
import type { Step } from './steps.js'

export const NO_FOLDER = 'this session has no folder of its own, so no file goes through the browser'

export interface FoundFile {
  /** Real: no link is left in it. */
  path: string
  size: number
}

/** Whether `path` lies in `folder` or is it; both already resolved. */
export function isInside(folder: string, path: string): boolean {
  const way = relative(folder, path)
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way)
}

/** The regular file `named`, by a whole path or one from `folder`, links followed; `outside` — it lies elsewhere, `gone` — there is none. */
export async function fileInside(folder: string, named: string): Promise<FoundFile | 'outside' | 'gone'> {
  if (named.includes('\0')) return 'gone'
  try {
    const root = await realpath(folder)
    const wanted = resolve(folder, named)
    // Before a look at the disk: whether a file elsewhere exists is not told.
    if (!isInside(resolve(folder), wanted) && !isInside(root, wanted)) return 'outside'
    const path = await realpath(wanted)
    if (!isInside(root, path)) return 'outside'
    const found = await stat(path)
    return found.isFile() ? { path, size: found.size } : 'gone'
  } catch {
    return 'gone'
  }
}

/** The steps with the files of `attach` as real paths; one outside the session's folder refuses the whole call before its first step. */
export async function withFiles(steps: readonly Step[], folder: string | undefined): Promise<Step[]> {
  const real = async (named: string): Promise<string> => {
    if (folder === undefined) throw new BrowserRefused(`${NO_FOLDER}; nothing was done`)
    const found = await fileInside(folder, named)
    if (found === 'outside') throw new BrowserRefused(`${named} is outside this session's folder, and only its files are attached; nothing was done`)
    if (found === 'gone') throw new BrowserRefused(`there is no file ${named}; nothing was done`)
    return found.path
  }
  return Promise.all(steps.map(async (step) => (step.do === 'attach' ? { ...step, files: await Promise.all(step.files.map(real)) } : step)))
}
