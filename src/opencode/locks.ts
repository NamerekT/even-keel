import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { isAlive } from '../agent/process.js'

/**
 * Removes the account's OpenCode locks whose owner process is gone (BTN-1987). OpenCode keeps a lock as a folder
 * `state/opencode/locks/<hash>.lock` with `meta.json` (`pid`, `hostname`) and a heartbeat, and takes over another's
 * lock only once the heartbeat is a minute old, not when its owner died. A command that exits while OpenCode still
 * installs its plugin dependencies in the background, `opencode models` among them, leaves such a lock, and the next
 * session of the account then waits that minute silently before its first event. A lock of another machine or with no
 * readable owner is kept.
 */
export function clearDeadLocks(dir: string, { host = hostname(), alive = isAlive }: { host?: string; alive?: (pid: number) => boolean } = {}): void {
  const locks = join(dir, 'state', 'opencode', 'locks')
  let names: string[]
  try {
    names = readdirSync(locks)
  } catch {
    return
  }
  for (const name of names) {
    const lock = join(locks, name)
    const owner = ownerOf(lock)
    if (owner === undefined || owner.hostname !== host || alive(owner.pid)) continue
    rmSync(lock, { recursive: true, force: true })
  }
}

function ownerOf(lock: string): { pid: number; hostname: string } | undefined {
  try {
    const meta = JSON.parse(readFileSync(join(lock, 'meta.json'), 'utf8')) as { pid?: unknown; hostname?: unknown }
    return typeof meta.pid === 'number' && typeof meta.hostname === 'string' ? { pid: meta.pid, hostname: meta.hostname } : undefined
  } catch {
    return undefined
  }
}
