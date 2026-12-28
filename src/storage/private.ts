import { chmodSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameOver } from './atomic.js'

// The state database and every copy of it hold keys and tokens in the clear (BTN-2687): their folders are the owner's
// only, which closes all that is in them. Windows has no such modes: a folder there has its parent's access.

/**
 * Leaves an existing folder to its owner alone. Returns why it stays open to others — a disk without permissions, a
 * folder of another user — or `null`.
 */
export function closeToOwner(dir: string): string | null {
  if (process.platform === 'win32') return null
  try {
    if ((statSync(dir).mode & 0o077) === 0) return null
    chmodSync(dir, 0o700)
    const mode = statSync(dir).mode & 0o777
    return (mode & 0o077) === 0 ? null : `its mode stays ${mode.toString(8)}`
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/**
 * Makes the folder closed from the start, or closes the one that is there, before anything is written into it. Parents
 * it has to make are ordinary folders. Returns as `closeToOwner`.
 */
export function makePrivateDir(dir: string): string | null {
  mkdirSync(dirname(dir), { recursive: true })
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return closeToOwner(dir)
}

/** `makePrivateDir` for a working folder of the service: what stays open goes to the log. */
export function keepPrivate(dir: string): void {
  const open = makePrivateDir(dir)
  if (open !== null) console.log(`storage: ${dir} stays readable by other users: ${open}`)
}

/**
 * The file whole or not at all, the owner's only from its first byte. Unlike `writeAtomic` with a mode it never calls
 * chmod, which a disk without permissions refuses.
 */
export function writePrivate(file: string, text: string): void {
  const temp = `${file}.${process.pid}.tmp`
  try {
    writeFileSync(temp, text, { mode: 0o600 })
    renameOver(temp, file)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
}
