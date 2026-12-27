import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { isInside, samePath } from '../paths.js'

/**
 * The rules files OpenCode 2 may take from above the worktree. It goes from the session's folder up to the home folder
 * and takes `AGENTS.md`, else `CLAUDE.md`, of each folder, while 1.x stops at the worktree's root: a worktree inside the
 * main checkout gets the rules of both (BTN-2328, BTN-2353). The `own-rules` plugin cuts these from each request;
 * OpenCode's only switch drops every `CLAUDE.md`, the nested ones too, and no `AGENTS.md`. A file that is not there
 * now is named too: a session keeps the text it began with.
 */
export function rulesAbove(cwd: string, home: string = homedir()): string[] {
  const start = real(cwd)
  const stop = real(home)
  if (!isInside(start, stop)) return []
  const folders = [start]
  while (!samePath(folders.at(-1)!, stop) && dirname(folders.at(-1)!) !== folders.at(-1)) folders.push(dirname(folders.at(-1)!))
  const root = folders.findIndex((folder) => existsSync(join(folder, '.git')))
  if (root < 0) return []
  return folders.slice(root + 1).flatMap((folder) => [join(folder, 'AGENTS.md'), join(folder, 'CLAUDE.md')])
}

function real(folder: string): string {
  try {
    return realpathSync.native(folder)
  } catch {
    return folder
  }
}
