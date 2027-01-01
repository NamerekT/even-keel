/**
 * Brings `desktop/node_modules` to `desktop/package-lock.json` before the installer and before a run from the sources:
 * electron-builder only warns about a package that is not there and builds an app that dies at its start. The
 * installer runs this file with plain `node`, so it imports nothing but Node's own modules.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const FOLDER = join(import.meta.dirname, '..', 'desktop')

type Locked = { version: string; optional?: boolean; devOptional?: boolean }

const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T

function installedVersion(folder: string): string | null {
  try {
    return read<{ version: string }>(join(folder, 'package.json')).version
  } catch {
    return null
  }
}

/** The packages of `folder` that are not installed as its lock says. */
export function wrongPackages(folder: string): string[] {
  const manifest = read<Partial<Record<'dependencies' | 'devDependencies', Record<string, string>>>>(join(folder, 'package.json'))
  const { packages } = read<{ packages: Record<string, Locked> }>(join(folder, 'package-lock.json'))
  const declared = Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })
  const unlocked = declared.filter(([name, version]) => packages[`node_modules/${name}`]?.version !== version).map(([name, version]) => `${name}@${version} (not in package-lock.json)`)
  const wrong = Object.entries(packages).flatMap(([path, { version, optional, devOptional }]) => {
    if (path === '') return []
    const installed = installedVersion(join(folder, path))
    // An optional package of another system is not installed.
    if (installed === version || (installed === null && (optional || devOptional))) return []
    const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
    return [`${name}@${version} (${installed === null ? 'missing' : `installed ${installed}`})`]
  })
  return [...unlocked, ...wrong].sort()
}

function npmCi(): void {
  // One string through a shell: `npm` is a .cmd file on Windows.
  if (spawnSync('npm ci', { cwd: FOLDER, stdio: 'inherit', shell: true }).status !== 0) throw new Error('npm ci failed in desktop/')
}

/** Runs `npm ci` when the packages are not the lock's, and throws the names of those it did not bring. */
export function matchPackages(folder: string = FOLDER, install: () => void = npmCi): void {
  const wrong = wrongPackages(folder)
  if (wrong.length === 0) return
  console.log(`desktop packages are not as package-lock.json has them (${wrong.length}): npm ci`)
  install()
  const left = wrongPackages(folder)
  if (left.length > 0) throw new Error(`desktop packages are still not as package-lock.json has them: ${left.join(', ')}`)
}

if (import.meta.main) {
  try {
    matchPackages()
  } catch (error) {
    console.error(`desktop-packages: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
