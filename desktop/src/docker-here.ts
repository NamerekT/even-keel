// The real commands and files of `DockerSetup` and `HubSearch`.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join, parse } from 'node:path'
import { findBinary } from '../../src/paths.js'
import { refreshWindowsPath } from '../../src/windows-path.js'
import { connectionLost } from './connection.js'
import type { DockerDeps } from './docker.js'
import { answersBy, isTaken, readInstallation, sleep } from './here.js'
import { findHub, type Get } from './hub.js'
import { run } from './run.js'
import type { SearchDeps } from './search.js'

/** The registry of our image: any answer, a refusal too, says the connection is there. */
const REGISTRY = 'https://ghcr.io/v2/'

/** `net.fetch` of Electron with a body; the cookies of its answer stay with the app. */
export type Post = (url: string, body: object, key?: string) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

/** What this app itself was started with must not outrank the folder's `.env`. */
export function dockerEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/^(?:EVEN_KEEL|COMPOSE)_/i.test(name)))
}

/** Whether nothing may listen there: a port Windows keeps for itself has no listener and is refused all the same. */
const isRefused = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(true))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(false)))
  })

/** Every file or none, over nothing. */
export function writeNew(folder: string, files: Record<string, string>): void {
  mkdirSync(folder, { recursive: true })
  const written: string[] = []
  try {
    for (const [name, text] of Object.entries(files)) {
      const path = join(folder, name)
      writeFileSync(path, text, { flag: 'wx', mode: name === '.env' ? 0o600 : 0o644 })
      written.push(path)
    }
  } catch (error) {
    for (const path of written) rmSync(path)
    throw error
  }
}

async function there(): Promise<boolean> {
  await refreshWindowsPath()
  return findBinary('docker', process.env)
}

const runDocker: DockerDeps['run'] = (args, heard = () => {}, { limitMs, stop, ...options } = {}) =>
  run(['docker', ...args], heard, { ...options, env: dockerEnv(process.env), stop: limitMs === undefined ? stop : AbortSignal.timeout(limitMs) })

/** Docker Desktop holds a command while it starts. */
const ASK_MS = 20_000

/** Not in a folder of the person's: `docker compose` looks there and above it for files of a project. */
const NOWHERE = parse(homedir()).root

const DESKTOP_MS = 150_000

/** Docker Desktop: its own command waits until the engine is there; one before 4.37 has none, and its program is started. */
async function startDesktop(): Promise<boolean> {
  const until = Date.now() + DESKTOP_MS
  const { code } = await runDocker(['desktop', 'start'], undefined, { limitMs: DESKTOP_MS })
  if (code !== 0) {
    const program = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Docker', 'Docker', 'Docker Desktop.exe')
    if (!existsSync(program)) return false
    spawn(program, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
  }
  for (;;) {
    if ((await runDocker(['version'], undefined, { limitMs: ASK_MS })).code === 0) return true
    if (Date.now() > until) return false
    await sleep(2_000)
  }
}

export const searchDeps = (get: Get): SearchDeps => ({
  installation: readInstallation,
  docker: there,
  run: (args, limitMs = ASK_MS) => runDocker(args, undefined, { limitMs, cwd: NOWHERE }),
  find: (address) => findHub(address, get),
  answers: answersBy(get),
  startDocker: startDesktop,
})

export function dockerDeps(get: Get, post: Post): DockerDeps {
  return {
    folder: join(homedir(), 'even-keel-docker'),
    there,
    run: runDocker,
    lost: (done) => connectionLost({ online: () => get(REGISTRY).then(() => true, () => false), sleep }, done),
    list: (folder) => (existsSync(folder) ? readdirSync(folder) : []),
    taken: async (port) => (await isTaken(port)) || (await isTaken(port, '::1')) || (await isRefused(port)),
    key: () => randomBytes(32).toString('hex'),
    fetch: async (url) => {
      try {
        const answer = await get(url)
        return answer.status === 200 ? await answer.text() : null
      } catch {
        return null
      }
    },
    write: writeNew,
    answers: answersBy(get),
    ask: async <T>(url: string, key: string, name: string, body: object) => {
      const answer = await post(`${url}/api/${name}`, body, key)
      if (!answer.ok) throw new Error(`${name}: ${answer.status} ${await answer.text()}`)
      return JSON.parse(await answer.text()) as T
    },
    signIn: async (url, key) => void (await post(`${url}/api/auth/key`, { key })),
  }
}
