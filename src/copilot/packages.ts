/**
 * Where a Copilot binary unpacks itself (BTN-2489): each version's first run writes some 300 MB into
 * `<COPILOT_PKG_CACHE_HOME>/pkg/<platform>/<version>`, by default the person's cache, and the CLI never removes it.
 * Even Keel's own copy unpacks into its version folder, so the sweep of the copies takes the package along.
 */
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isAlive } from '../agent/process.js'

/** `ownBinary` — of Even Keel's copy; `undefined` — the installed CLI's, whose packages are the person's. */
export function packagesEnv(base: NodeJS.ProcessEnv, ownBinary: string | undefined): NodeJS.ProcessEnv {
  return ownBinary === undefined ? base : { ...base, COPILOT_PKG_CACHE_HOME: dirname(ownBinary) }
}

const IN_USE = /^inuse\.(\d+)\.lock$/

function names(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** A process marks the package it runs from with `inuse.<pid>.lock`; a killed one leaves its mark behind (1.0.119). */
export function packageInUse(folder: string): boolean {
  const pkg = join(folder, 'pkg')
  return names(pkg).some((platform) =>
    names(join(pkg, platform)).some((version) =>
      names(join(pkg, platform, version)).some((file) => {
        const pid = IN_USE.exec(file)?.[1]
        return pid !== undefined && isAlive(Number(pid))
      }),
    ),
  )
}
