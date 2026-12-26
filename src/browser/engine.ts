import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { notice, type Notice } from '../notice/notice.js'
import { killBrowser } from './left.js'

/** A refusal the session can act on: its text is the tool's error. */
export class BrowserRefused extends Error {}

const ENGINE = 'chromium'
/** The engine of versions before BTN-2480: its folders only take the room. */
const OLD_ENGINE = /^chromium_headless_shell-\d+$/
/** Playwright writes it when a browser is unpacked whole. */
const COMPLETE = 'INSTALLATION_COMPLETE'
const RETRY_MS = 10 * 60_000
const INSTALL_TIMEOUT_MS = 15 * 60_000
const CHECK_TIMEOUT_MS = 10_000
const OUTPUT_CHARS = 4_000
const OFFLINE = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|socket hang up|timed out/i
const NO_LIBRARY = /error while loading shared libraries: ([^\s:]+)/

/** Told the pid of a process that started, `undefined` once it is gone. */
type Started = (pid: number | undefined) => void
export const STOPPING = 'Even Keel is stopping: call again in a minute'

export interface EngineDeps {
  /** Where the browsers of this Even Keel are; Playwright's own layout inside. */
  dir: string
  /** The environment of the download: the service's, without the credentials. */
  env: () => NodeJS.ProcessEnv
  log: (line: string) => void
  /** `problem()` changed. */
  onChange: () => void
  now?: () => number
  /** The download; Playwright's own installer by default (tests). */
  install?: (dir: string, env: NodeJS.ProcessEnv, started: Started) => Promise<{ ok: boolean; output: string }>
  /** What the engine prints when it cannot start; the real run by default (tests). */
  check?: (executable: string, env: NodeJS.ProcessEnv, started: Started) => Promise<string>
}

/** `playwright-core`'s folder: `cli.js` and `browsers.json` are not in its `exports`. */
function library(): string {
  return dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'))
}

/** The build of the engine this version of the library drives. */
export function engineRevision(): string {
  const { browsers } = JSON.parse(readFileSync(join(library(), 'browsers.json'), 'utf8')) as { browsers: Array<{ name: string; revision: string }> }
  return browsers.find((each) => each.name === ENGINE)!.revision
}

export function engineIn(dir: string): string | undefined {
  const folder = join(dir, `${ENGINE}-${engineRevision()}`)
  if (!existsSync(join(folder, COMPLETE))) return undefined
  const file = process.platform === 'win32' ? ['chrome.exe'] : process.platform === 'darwin' ? ['Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'] : ['chrome']
  return readdirSync(folder, { withFileTypes: true })
    .filter((each) => each.isDirectory())
    .map((each) => join(folder, each.name, ...file))
    .find((each) => existsSync(each))
}

/** The command that brings the libraries Linux lacks; it needs root. */
export function librariesCommand(): string {
  const { version } = JSON.parse(readFileSync(join(library(), 'package.json'), 'utf8')) as { version: string }
  return `sudo npx playwright-core@${version} install-deps ${ENGINE}`
}

/**
 * The Chromium of one machine (BTN-2207, `docs/browser.md`), the whole one: its headless shell captures no tab (BTN-2480).
 * It is downloaded when a project has the `browser` package on, not with Even Keel, and again when a new version of the library wants another build.
 */
export class BrowserEngine {
  private running: Promise<void> | undefined
  private failed: { notice: Notice; at: number } | undefined
  private executable: string | undefined
  /** The engine is here and starts. */
  private checked = false

  private stopped = false
  /** The download or the check at work: neither may outlive the service. */
  private child: number | undefined

  constructor(private readonly deps: EngineDeps) {}

  /** Ends a download at work; none starts again. */
  async close(): Promise<void> {
    this.stopped = true
    if (this.child !== undefined) await killBrowser({ pid: this.child }, this.deps.log)
    await this.running
  }

  installed(): string | undefined {
    if (this.executable === undefined || !existsSync(this.executable)) this.executable = engineIn(this.deps.dir)
    return this.executable
  }

  /** What the page shows at the package; `undefined` — the engine is ready or nobody asked for it yet. */
  problem(): Notice | undefined {
    if (this.running !== undefined && this.installed() === undefined) return notice('browser.installing', {})
    return this.failed?.notice
  }

  /** Brings the engine in the background. A failure is tried again every 10 minutes for the packages' check, `now` — at once: a person pressed the button. */
  want(now = false): void {
    if (this.checked || this.stopped || this.running !== undefined) return
    if (!now && this.failed !== undefined && this.now() - this.failed.at < RETRY_MS) return
    this.start()
  }

  /** The engine for a call that needs it now; waits for a download up to `waitMs`. */
  async ready(waitMs: number): Promise<string> {
    if (this.stopped) throw new BrowserRefused(STOPPING)
    if (!this.checked && this.running === undefined) this.start()
    if (this.running !== undefined) {
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), waitMs)))
      const outcome = await Promise.race([this.running, late])
      clearTimeout(timer)
      if (this.stopped) throw new BrowserRefused(STOPPING)
      if (outcome === 'late') throw new BrowserRefused("the browser is being downloaded to this machine, about 200 MB, once: call again in a minute or two")
    }
    const file = this.installed()
    if (file === undefined || this.failed !== undefined) throw new BrowserRefused(refusalOf(this.failed?.notice))
    return file
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private start(): void {
    this.running = this.bring().finally(() => {
      this.running = undefined
      this.deps.onChange()
    })
    this.deps.onChange()
  }

  private async bring(): Promise<void> {
    this.failed = undefined
    const started = (pid: number | undefined) => (this.child = pid)
    try {
      if (this.installed() === undefined) {
        this.deps.log('browser: downloading the engine')
        const { ok, output } = await (this.deps.install ?? installEngine)(this.deps.dir, this.deps.env(), started)
        if (this.stopped) return
        if (!ok || this.installed() === undefined) {
          const last = output.trim().split('\n').at(-1) ?? ''
          this.deps.log(`browser: the engine was not downloaded: ${last.slice(0, 300)}`)
          return this.fail(OFFLINE.test(output) ? notice('browser.offline', {}) : notice('browser.installFailed', {}))
        }
        this.deps.log('browser: the engine is downloaded')
        this.dropOld()
      }
      const library = NO_LIBRARY.exec(await (this.deps.check ?? checkEngine)(this.installed()!, this.deps.env(), started))?.[1]
      if (library !== undefined) {
        this.deps.log(`browser: the engine cannot start, the system lacks ${library}`)
        return this.fail(notice('browser.noLibraries', { library, command: librariesCommand() }))
      }
      this.checked = true
    } catch (error) {
      this.deps.log(`browser: ${(error as Error).message}`)
      this.fail(notice('browser.installFailed', {}))
    }
  }

  private dropOld(): void {
    for (const name of readdirSync(this.deps.dir)) {
      if (!OLD_ENGINE.test(name)) continue
      try {
        rmSync(join(this.deps.dir, name), { recursive: true, force: true })
      } catch (error) {
        this.deps.log(`browser: the old engine stays on the disk: ${(error as Error).message}`)
      }
    }
  }

  private fail(why: Notice): void {
    this.failed = { notice: why, at: this.now() }
  }
}

function refusalOf(why: Notice | undefined): string {
  if (why?.code === 'browser.offline') return 'there is no browser on this machine yet and it could not be downloaded: no network to cdn.playwright.dev. Tell the user; a later call tries again'
  if (why?.code === 'browser.noLibraries') {
    const { library, command } = why.params as { library: string; command: string }
    return `the browser cannot start on this machine: Linux lacks ${library}. The user has to run once on it: ${command}`
  }
  return "there is no browser on this machine and it could not be downloaded: the reason is in Even Keel's log. Tell the user; a later call tries again"
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, started: Started): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    let output = ''
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: timeoutMs })
    started(child.pid)
    child.once('exit', () => started(undefined))
    const take = (chunk: Buffer) => (output = (output + chunk.toString('utf8')).slice(-OUTPUT_CHARS))
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    child.on('error', (error) => resolve({ ok: false, output: `${output}\n${error.message}` }))
    child.on('close', (code, signal) => resolve({ ok: code === 0, output: signal === null ? output : `${output}\ntimed out` }))
  })
}

/** The folder goes only into the child's environment: sessions inherit the service's, and a project has a Playwright of its own. */
function installEngine(dir: string, env: NodeJS.ProcessEnv, started: Started): Promise<{ ok: boolean; output: string }> {
  return run(process.execPath, [join(library(), 'cli.js'), 'install', ENGINE, '--no-shell', '--no-progress'], { ...env, PLAYWRIGHT_BROWSERS_PATH: dir }, INSTALL_TIMEOUT_MS, started)
}

/** Only Linux may lack libraries; the dynamic loader says so before the engine's first line. */
async function checkEngine(executable: string, env: NodeJS.ProcessEnv, started: Started): Promise<string> {
  return process.platform === 'linux' ? (await run(executable, ['--version'], env, CHECK_TIMEOUT_MS, started)).output : ''
}
