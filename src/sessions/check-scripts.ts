import { readFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { checkOf, scriptFolders, type Check } from './checks.js'

/** The package scripts of a folder's `package.json`; none — no such file, or not one of scripts. */
export async function packageScripts(folder: string): Promise<Record<string, string>> {
  try {
    const scripts = (JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')) as { scripts?: unknown }).scripts
    if (typeof scripts !== 'object' || scripts === null) return {}
    return Object.fromEntries(Object.entries(scripts).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch {
    return {}
  }
}

/**
 * What each of a session feed's commands checks, `/api/project/checks` (BTN-1304): read against the project's check
 * commands and the scripts of its checkout's `package.json`, and of the checkout's folders the commands name
 * (`npm --prefix desktop run typecheck`, BTN-2418); a command that checks nothing is left out.
 */
export async function commandChecks(folder: string | undefined, checks: readonly string[], commands: readonly string[]): Promise<Record<string, Check>> {
  const scripts = folder === undefined ? {} : await packageScripts(folder)
  const folders: Record<string, Record<string, string>> = {}
  for (const named of folder === undefined ? [] : new Set([...commands, ...Object.values(scripts)].flatMap(scriptFolders))) {
    const path = relative(folder!, resolve(folder!, named))
    if (path.split(/[\\/]/)[0] === '..' || isAbsolute(path)) continue
    const own = await packageScripts(join(folder!, path))
    if (Object.keys(own).length > 0) folders[named] = own
  }
  const found: Record<string, Check> = {}
  for (const command of commands) {
    const check = checkOf(command, { checks, scripts, folders })
    if (check !== null) found[command] = check
  }
  return found
}
