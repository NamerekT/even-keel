import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { isInside, samePath } from '../paths.js'

/** Drops every `CLAUDE.md` OpenCode 2 would find itself; the config's `instructions` still load. */
export const NO_CLAUDE_RULES = { OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: '1' }

/**
 * The project's `CLAUDE.md` files a turn of OpenCode 2 has to be given by name, with its own search off
 * (`NO_CLAUDE_RULES`); `undefined` — the search finds the right ones. OpenCode 2 goes from the session's folder up to
 * the home folder and takes `AGENTS.md`, else `CLAUDE.md`, of each folder, while 1.x stops at the worktree's root: a
 * worktree inside the main checkout gets the rules of both (BTN-2328). The search is off only when it would find a
 * `CLAUDE.md` above the root, since a nested `CLAUDE.md`, read with the files near it, is off with it.
 */
export function claudeRules(cwd: string, home: string = homedir()): string[] | undefined {
  const start = real(cwd)
  const stop = real(home)
  if (!isInside(start, stop)) return undefined
  const folders = [start]
  while (!samePath(folders.at(-1)!, stop) && dirname(folders.at(-1)!) !== folders.at(-1)) folders.push(dirname(folders.at(-1)!))
  const root = folders.findIndex((folder) => existsSync(join(folder, '.git')))
  if (root < 0) return undefined
  const found = (of: string[]) => of.filter((folder) => !existsSync(join(folder, 'AGENTS.md'))).map((folder) => join(folder, 'CLAUDE.md')).filter((file) => existsSync(file))
  return found(folders.slice(root + 1)).length === 0 ? undefined : found(folders.slice(0, root + 1))
}

function real(folder: string): string {
  try {
    return realpathSync.native(folder)
  } catch {
    return folder
  }
}
