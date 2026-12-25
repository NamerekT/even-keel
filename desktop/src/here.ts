// What this computer has already (docs/desktop/setup.md): an Even Keel, a machine of another hub, a Node.js to run it on.
import { spawn } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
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
import type { Ran, RunOptions, SetupDeps } from './setup.js'

export type Here =
  | { kind: 'none' }
  /** `start` — the command that starts it when it does not answer; `null` — not the app's to start. */
  | { kind: 'hub'; url: string; start: string[] | null }
  | { kind: 'machine'; hub: string }
  /** Another program holds the port Even Keel would take. */
  | { kind: 'taken'; port: number }

export interface HereDeps {
  env: NodeJS.ProcessEnv
  home: string
  registry(key: string, name: string): Promise<string | null>
  exists(path: string): boolean
  /** `null` — no such file. */
  read(path: string): string | null
  ask(url: string): Promise<HubCheck['kind']>
  /** Whether anything listens on the port of this computer. */
  taken(port: number): Promise<boolean>
}

/** `EVEN_KEEL_HOST`, `EVEN_KEEL_PORT` and the state folder as the service itself sees them: its `.env` under the environment. */
const envOf = ({ env, read }: Pick<HereDeps, 'env' | 'read'>, data: string): NodeJS.ProcessEnv => ({ ...parseEnv(read(join(data, '.env')) ?? ''), ...env })

/** A wrong port keeps the service from starting at all, so the usual address does as well. */
function urlOf(env: NodeJS.ProcessEnv): string {
  const address = pageAddressOf(env)
  return 'url' in address ? address.url : localUrlOf(listenOf({}))
}

const dataOf = ({ env, home }: Pick<HereDeps, 'env' | 'home'>): string => env.EVEN_KEEL_DATA || dataDirOf(env, 'win32', home)

export async function readHere(deps: HereDeps): Promise<Here> {
  const [run, service] = await Promise.all([deps.registry(RUN_KEY, RUN_VALUE), deps.registry(SERVICE_KEY, 'ImagePath')])
  const kept = run === null ? null : autostartOf(run)
  const autostart = kept !== null && deps.exists(kept.exe) ? kept : null
  const serviceHome = service === null ? null : serviceHomeOf(service)
  const data = autostart === null ? (serviceHome ?? dataOf(deps)) : (autostart.data ?? autostart.root)
  const env = envOf(deps, data)
  const hub = hubOfMachine(deps.read(join(env.EVEN_KEEL_STATE_DIR ?? join(data, 'state'), LINK_FILE)))
  if (hub !== null) return { kind: 'machine', hub }

  const url = urlOf(env)
  if (autostart !== null) return { kind: 'hub', url, start: autostartControl(autostart.exe, hostArgsOf(autostart)).start }
  if (service !== null) return { kind: 'hub', url, start: null }
  // Started by hand from a terminal, or a container.
  const answer = await deps.ask(url)
  if (answer === 'ok' || answer === 'refusedName') return { kind: 'hub', url, start: null }
  const port = Number(new URL(url).port || 80)
  return answer !== 'unreachable' || (await deps.taken(port)) ? { kind: 'taken', port } : { kind: 'none' }
}

/** The name of the hub in the `machine-link.json` of a machine; `null` — this is none. */
function hubOfMachine(file: string | null): string | null {
  if (file === null) return null
  try {
    return new URL((JSON.parse(file) as { hub: string }).hub).hostname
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

const isTaken = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ port, host: '127.0.0.1', timeout: 2_000 })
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

/** The environment of a command: the chosen Node.js first, since the packages' own scripts look for `node` on `PATH`. */
function childEnv(node: string | undefined): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  if (node === undefined) return env
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'Path'
  env[key] = `${dirname(node)};${env[key] ?? ''}`
  return env
}

/** Kept of a command's output: enough for its end, whatever it printed before. */
const OUTPUT = 100_000

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function run([program, ...args]: string[], heard: (output: string) => void, { node, stop }: RunOptions = {}): Promise<Ran> {
  return new Promise((resolve) => {
    let output = ''
    const child = spawn(program!, args, { env: childEnv(node), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal: stop })
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (text: string) => {
        output = (output + text).slice(-OUTPUT)
        heard(output)
      })
    }
    child.on('error', (error) => resolve({ code: null, output: `${output}${error.message}` }))
    child.on('close', (code) => resolve({ code, output }))
  })
}

/** `get` — Electron's fetch, as the address screen uses it. */
export function setupDeps(get: Get): SetupDeps {
  const { env } = process
  const home = homedir()
  return {
    here: () =>
      readHere({
        env,
        home,
        registry: async (key, name) => (await readRegistryValueAsync(key, name, QUERY_MS))?.value ?? null,
        exists: existsSync,
        read,
        ask: async (url) => (await checkHub(url, get)).kind,
        taken: isTaken,
      }),
    url: () => urlOf(envOf({ env, read }, dataOf({ env, home }))),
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
    answers: (url, timeoutMs) => {
      const request = async () => {
        const { kind } = await checkHub(url, get)
        if (kind !== 'ok') throw new Error(kind)
      }
      return waitForPage(url, { request, now: Date.now, sleep, timeoutMs })
    },
  }
}
