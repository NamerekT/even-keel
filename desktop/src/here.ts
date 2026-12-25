// What this computer has already (docs/desktop/setup.md): an Even Keel, a machine of another hub, a Node.js to run it on.
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { autostartOf, hostArgsOf, RUN_KEY, RUN_VALUE } from '../../src/autostart.js'
import { NODE_MAJOR } from '../../src/cli-install.js'
import { pageAddressOf, waitForPage } from '../../src/cli-page.js'
import { dataDirOf, listenOf, localUrlOf } from '../../src/listen.js'
import { LINK_FILE } from '../../src/machine/join.js'
import { findBinary, pathFolders, pathKey } from '../../src/paths.js'
import { autostartControl } from '../../src/updates/control.js'
import { refreshWindowsPath } from '../../src/windows-path.js'
import { readRegistryValueAsync } from '../../src/windows-registry.js'
import { SERVICE_KEY, serviceHomeOf } from '../../src/windows-service.js'
import { connectionLost, REGISTRY_PING } from './connection.js'
import { checkHub, type Get, type HubCheck } from './hub.js'
import { siteOf } from './rules.js'
import { run } from './run.js'
import type { SetupDeps } from './setup.js'

export type Here =
  | { kind: 'none' }
  /** `start` — the command that starts it when it does not answer; `null` — not the app's to start. */
  | { kind: 'hub'; url: string; start: string[] | null }
  | ({ kind: 'machine' } & HubOfMachine)
  /** Another program holds the port Even Keel would take. */
  | { kind: 'taken'; port: number }

/** The hub a machine works for. */
export interface HubOfMachine {
  /** Its name in the address for machines. */
  hub: string
  /** The address of its page, when the hub told the machine one. */
  page?: string | undefined
}

export interface HereDeps {
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  home: string
  /** `null` — no such value, and none anywhere but on Windows. */
  registry(key: string, name: string): Promise<string | null>
  exists(path: string): boolean
  /** `null` — no such file. */
  read(path: string): string | null
  ask(url: string): Promise<HubCheck['kind']>
  /** Whether anything listens on the port of this computer. */
  taken(port: number): Promise<boolean>
}

/** All the app takes from an `.env`: the keys and tokens beside them are none of its business. */
const TAKEN_OF_ENV = ['EVEN_KEEL_HOST', 'EVEN_KEEL_PORT', 'EVEN_KEEL_STATE_DIR']

/** The address and the state folder as the service itself sees them: its `.env` under the environment. */
function envOf({ env, read }: Pick<HereDeps, 'env' | 'read'>, data: string): NodeJS.ProcessEnv {
  const file = parseEnv(read(join(data, '.env')) ?? '')
  return { ...Object.fromEntries(TAKEN_OF_ENV.flatMap((name) => (file[name] === undefined ? [] : [[name, file[name]]]))), ...env }
}

/** A wrong port keeps the service from starting at all, so the usual address does as well. */
function urlOf(env: NodeJS.ProcessEnv): string {
  const address = pageAddressOf(env)
  return 'url' in address ? address.url : localUrlOf(listenOf({}))
}

const dataOf = ({ env, platform, home }: Pick<HereDeps, 'env' | 'platform' | 'home'>): string => env.EVEN_KEEL_DATA || dataDirOf(env, platform, home)

/** The Even Keel installed on this computer, as its files say it, whether it runs or not. */
export interface Installation {
  /** Where its page is, or would be. */
  url: string
  /** It starts by itself, so it is there even when it does not answer. */
  installed: boolean
  /** What starts it at sign-in; `null` — nothing the app may run. */
  start: string[] | null
  /** The hub it works for as a machine; `null` — it is none. */
  machine: HubOfMachine | null
}

export async function installationOf(deps: Pick<HereDeps, 'env' | 'platform' | 'home' | 'registry' | 'exists' | 'read'>): Promise<Installation> {
  const [run, service] = await Promise.all([deps.registry(RUN_KEY, RUN_VALUE), deps.registry(SERVICE_KEY, 'ImagePath')])
  const kept = run === null ? null : autostartOf(run)
  const autostart = kept !== null && deps.exists(kept.exe) ? kept : null
  const serviceHome = service === null ? null : serviceHomeOf(service)
  const data = autostart === null ? (serviceHome ?? dataOf(deps)) : (autostart.data ?? autostart.root)
  const env = envOf(deps, data)
  return {
    url: urlOf(env),
    installed: autostart !== null || service !== null,
    start: autostart === null ? null : autostartControl(autostart.exe, hostArgsOf(autostart)).start,
    machine: hubOfMachine(deps.read(join(env.EVEN_KEEL_STATE_DIR ?? join(data, 'state'), LINK_FILE))),
  }
}

export async function readHere(deps: HereDeps): Promise<Here> {
  const { url, installed, start, machine } = await installationOf(deps)
  if (machine !== null) return { kind: 'machine', ...machine }
  if (installed) return { kind: 'hub', url, start }
  // Started by hand from a terminal, or a container.
  const answer = await deps.ask(url)
  if (answer === 'ok' || answer === 'refusedName') return { kind: 'hub', url, start: null }
  const port = Number(new URL(url).port || 80)
  return answer !== 'unreachable' || (await deps.taken(port)) ? { kind: 'taken', port } : { kind: 'none' }
}

/** The hub in the `machine-link.json` of a machine; `null` — this is none. */
function hubOfMachine(file: string | null): HubOfMachine | null {
  if (file === null) return null
  try {
    const { hub, page } = JSON.parse(file) as { hub: string; page?: unknown }
    return { hub: new URL(hub).hostname, page: typeof page === 'string' ? (siteOf(page) ?? undefined) : undefined }
  } catch {
    return null
  }
}

export interface NodeFound {
  path: string
  /** The npm that came with it, run by it: `npm.cmd` would need a shell. */
  npm: string
}

/** `old` — the version there is instead, too old for Even Keel. */
export interface NodeHere {
  node: NodeFound | null
  old: string | null
}

export interface NodeDeps {
  env: NodeJS.ProcessEnv
  exists(path: string): boolean
  /** `null` — it does not run. */
  version(path: string): Promise<string | null>
}

/** The first Node.js new enough, on `PATH` or where its installer puts it: a version manager's older one may stand before it. */
export async function findNode({ env, exists, version }: NodeDeps): Promise<NodeHere> {
  const folders = [...pathFolders(env, 'win32'), join(env.ProgramFiles ?? 'C:\\Program Files', 'nodejs')]
  const seen = new Set<string>()
  let old: string | null = null
  for (const folder of folders) {
    const found = { path: join(folder, 'node.exe'), npm: join(folder, 'node_modules', 'npm', 'bin', 'npm-cli.js') }
    const key = pathKey(folder)
    if (seen.has(key)) continue
    seen.add(key)
    if (!exists(found.path) || !exists(found.npm)) continue
    const its = await version(found.path)
    if (its === null) continue
    if (Number(its.split('.')[0]) >= NODE_MAJOR) return { node: found, old: null }
    old ??= its
  }
  return { node: null, old }
}

const QUERY_MS = 10_000

function read(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

export const isTaken = (port: number, host = '127.0.0.1'): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ port, host, timeout: 2_000 })
    const answer = (taken: boolean) => {
      socket.destroy()
      resolve(taken)
    }
    socket.on('connect', () => answer(true)).on('error', () => answer(false)).on('timeout', () => answer(false))
  })

/** An app alias like winget's is there for `lstat` alone. */
function isThere(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const computer = {
  env: process.env,
  platform: process.platform,
  home: homedir(),
  registry: async (key: string, name: string) => (process.platform === 'win32' ? ((await readRegistryValueAsync(key, name, QUERY_MS))?.value ?? null) : null),
  exists: existsSync,
  read,
}

export const readInstallation = (): Promise<Installation> => installationOf(computer)

/** `get` — Electron's fetch, as the address screen uses it. */
export function setupDeps(get: Get): SetupDeps {
  const { env } = computer
  return {
    here: () => readHere({ ...computer, ask: async (url) => (await checkHub(url, get)).kind, taken: isTaken }),
    url: () => urlOf(envOf(computer, dataOf(computer))),
    node: async () => {
      await refreshWindowsPath()
      const version = async (path: string) => {
        const { code, output } = await run([path, '-p', 'process.versions.node'], () => {})
        return code === 0 ? output.trim() : null
      }
      return findNode({ env, exists: existsSync, version })
    },
    winget: () => findBinary('winget', env, 'win32', isThere),
    run,
    lost: (done) => connectionLost({ online: () => get(REGISTRY_PING).then(() => true, () => false), sleep }, done),
    answers: answersBy(get),
  }
}

/** Whether Even Keel answers at the address, waiting up to so long. */
export const answersBy = (get: Get) => (url: string, timeoutMs: number): Promise<boolean> => {
  const request = async () => {
    const { kind } = await checkHub(url, get)
    if (kind !== 'ok') throw new Error(kind)
  }
  return waitForPage(url, { request, now: Date.now, sleep, timeoutMs })
}
