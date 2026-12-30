import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { cp } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { fail } from '../notice/notice.js'
import type { InstalledServer, ServerEntry } from './model.js'

const run = promisify(execFile)
const NPM_TIMEOUT_MS = 5 * 60_000
const YES = new Set(['-y', '--yes'])

export interface NpxSpec {
  name: string
  range: string
  args: string[]
}

/** `npx -y <package>@<range> …`: the only command whose version Even Keel pins; `null` for any other. */
export function parseNpx(entry: ServerEntry): NpxSpec | null {
  if (typeof entry.command !== 'string' || !/^npx(\.cmd)?$/i.test(entry.command)) return null
  const args = Array.isArray(entry.args) ? entry.args.map(String) : []
  let at = 0
  while (at < args.length && YES.has(args[at]!)) at++
  const spec = args[at]
  if (spec === undefined || spec.startsWith('-')) return null
  const split = spec.lastIndexOf('@')
  const name = split > 0 ? spec.slice(0, split) : spec
  return { name, range: split > 0 ? spec.slice(split + 1) : 'latest', args: args.slice(at + 1) }
}

/** `npm view … version --json` prints one version, or a list of them for a range. */
export function latestOf(output: string): string | null {
  try {
    const value: unknown = JSON.parse(output)
    const last = Array.isArray(value) ? value.at(-1) : value
    return typeof last === 'string' ? last : null
  } catch {
    return null
  }
}

export function binOf(manifest: Record<string, unknown>, name: string): string | null {
  const { bin } = manifest
  if (typeof bin === 'string') return bin
  if (typeof bin !== 'object' || bin === null) return null
  const bins = bin as Record<string, unknown>
  const own = bins[name.split('/').at(-1)!]
  const chosen = typeof own === 'string' ? own : Object.values(bins).find((each) => typeof each === 'string')
  return typeof chosen === 'string' ? chosen : null
}

export function pinnedEntry(entry: ServerEntry, bin: string, args: string[]): ServerEntry {
  return { ...entry, command: 'node', args: [bin, ...args] }
}

/** npm's own error code in its output (`npm error code ECONNREFUSED`, `npm ERR! code E404`), for a page line without the output. */
export function npmCodeOf(output: string): string | undefined {
  return /^npm (?:error|ERR!) code ([A-Z0-9_]{1,24})$/m.exec(output)?.[1]
}

/** npm failed on `target`: its code for the page, its whole output only as the detail the log and a tip show (EKR-187). */
function npmFailed(target: string, error: unknown) {
  const output = (error as Error).message
  const code = npmCodeOf(output)
  return fail('packages.npmFailed', { spec: target, ...(code !== undefined && { code }) }, { detail: output }, { cause: error })
}

/** The version `npm view` gives the spec's range now. */
export async function resolveVersion(spec: NpxSpec): Promise<string> {
  const target = `${spec.name}@${spec.range}`
  try {
    const { stdout } = await npm(['view', target, 'version', '--json'], process.cwd())
    const version = latestOf(stdout)
    if (version === null) throw new Error(`no version in: ${stdout.slice(0, 200)}`)
    return version
  } catch (error) {
    throw npmFailed(target, error)
  }
}

/**
 * `--prefer-offline` spares a metadata check per cached package (see `npmInstall` for its price).
 * The prefix keeps `package.json` and `package-lock.json`: the exact tree the server runs, carried by a copy and
 * compared by Update. Install scripts of the package and its dependencies run only when the package allows them.
 */
export function installArgs(prefix: string, target: string, scripts = false): string[] {
  return ['install', '--prefix', prefix, '--no-audit', '--no-fund', '--omit=dev', '--save-exact', '--prefer-offline', ...(scripts ? [] : ['--ignore-scripts']), target]
}

/** The lock's packages by their path under `node_modules` (`x/ws` for a nested `ws`); `null` — no readable lock. */
export function lockedVersions(text: string): Record<string, string> | null {
  let lock: unknown
  try {
    lock = JSON.parse(text)
  } catch {
    return null
  }
  const packages = typeof lock === 'object' && lock !== null ? (lock as { packages?: unknown }).packages : undefined
  if (typeof packages !== 'object' || packages === null) return null
  const versions: Record<string, string> = {}
  for (const [path, entry] of Object.entries(packages as Record<string, unknown>)) {
    const version = typeof entry === 'object' && entry !== null ? (entry as { version?: unknown }).version : undefined
    if (path === '' || typeof version !== 'string') continue
    versions[path.replace(/^node_modules\//, '').split('/node_modules/').join('/')] = version
  }
  return versions
}

/** The lock's file of a server's prefix, `null` when there is none: an install from before locks were kept. */
export function lockOf(prefix: string): Record<string, string> | null {
  try {
    return lockedVersions(readFileSync(join(prefix, 'package-lock.json'), 'utf8'))
  } catch {
    return null
  }
}

/** The dependencies that changed between two locks, by name: `ws 8.0.0 → 8.1.0`, `fresh +0.1.0`, `old -1.0.0`. */
export function dependencyChanges(before: Record<string, string>, after: Record<string, string>, own: string): string[] {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => name !== own).sort()
  return names.flatMap((name) => {
    const was = before[name]
    const now = after[name]
    if (was === now) return []
    if (was === undefined) return [`${name} +${now}`]
    if (now === undefined) return [`${name} -${was}`]
    return [`${name} ${was} → ${now}`]
  })
}

/** Installs the version into `prefix` and returns the server that runs it with node; `scripts` — run install scripts. */
export async function installPinned(entry: ServerEntry, spec: NpxSpec, version: string, prefix: string, scripts = false): Promise<InstalledServer> {
  const target = `${spec.name}@${version}`
  try {
    // A missing working folder makes spawn report the executable itself as ENOENT.
    mkdirSync(prefix, { recursive: true })
    await npmInstall(installArgs(prefix, target, scripts), prefix)
  } catch (error) {
    throw npmFailed(target, error)
  }
  return pinnedServer(entry, spec, version, prefix)
}

/** Installs the dependencies of the folder's `package.json`, without its dev ones. */
export async function installDependencies(prefix: string): Promise<void> {
  await npmInstall(['install', '--prefix', prefix, '--no-audit', '--no-fund', '--omit=dev', '--prefer-offline'], prefix)
}

/**
 * `--prefer-offline` takes a cached version list whatever its age, the package's and every dependency's, so a version
 * published later is `ETARGET` (EKR-273): then one more run that asks the registry.
 */
async function npmInstall(args: string[], cwd: string): Promise<void> {
  try {
    await npm(args, cwd)
  } catch (error) {
    if (npmCodeOf((error as Error).message) !== 'ETARGET') throw error
    // Dropping the flag is not enough: a list under 5 minutes old is still taken, and an npmrc may prefer offline.
    await npm(args.flatMap((arg) => (arg === '--prefer-offline' ? ['--prefer-offline=false', '--prefer-online'] : [arg])), cwd)
  }
}

/** Copies the same version another install already has in `from` into `prefix`, instead of npm install. */
export async function copyPinned(entry: ServerEntry, spec: NpxSpec, version: string, from: string, prefix: string): Promise<InstalledServer> {
  await cp(from, prefix, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false })
  return pinnedServer(entry, spec, version, prefix)
}

/** The server that runs the bin of the version installed in `prefix` with node. */
export function pinnedServer(entry: ServerEntry, spec: NpxSpec, version: string, prefix: string): InstalledServer {
  const target = `${spec.name}@${version}`
  const home = join(prefix, 'node_modules', ...spec.name.split('/'))
  let manifest: Record<string, unknown> = {}
  try {
    manifest = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8')) as Record<string, unknown>
  } catch {}
  const bin = binOf(manifest, spec.name)
  if (bin === null) throw fail('packages.npmFailed', { spec: target }, { detail: 'the package has no bin' })
  return { entry: pinnedEntry(entry, resolve(home, bin), spec.args), npm: { name: spec.name, version } }
}

/** npm through node and its own `npm-cli.js` when found next to node: on Windows `npm.cmd` needs a shell. */
async function npm(args: string[], cwd: string): Promise<{ stdout: string }> {
  const cli = npmCli()
  const options = { cwd, timeout: NPM_TIMEOUT_MS, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }
  if (cli !== undefined) return run(process.execPath, [cli, ...args], options)
  return run('npm', args, { ...options, shell: process.platform === 'win32' })
}

function npmCli(): string | undefined {
  const base = dirname(process.execPath)
  return [join(base, 'node_modules', 'npm', 'bin', 'npm-cli.js'), join(base, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')].find((file) => existsSync(file))
}
