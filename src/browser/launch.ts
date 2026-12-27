import type { ChildProcess } from 'node:child_process'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import type { BrowserContext, BrowserType } from 'playwright-core'
import { BrowserRefused } from './engine.js'

const LAUNCH_MS = 20_000
export const VIEWPORT = { width: 1280, height: 800 }
const TICK_MS = 20
const LONGEST_REASON = 1_000

export type StartStep = 'process' | 'connection' | 'downloads' | 'gate' | 'cookies'

/**
 * How long a browser's start took, step by step, and how late the event loop ran meanwhile: Playwright talks to the
 * browser on it, some 14 exchanges in turn, so a busy process alone makes a start of a second take ten.
 */
export class StartClock {
  private steps: Array<{ name: StartStep; at: number }> = []
  private last = 0
  private late = { ticks: 0, sum: 0, most: 0 }
  private ended: number | undefined
  private readonly timer: NodeJS.Timeout

  constructor() {
    this.again()
    this.timer = setInterval(() => this.tick(), TICK_MS).unref()
  }

  /** The start goes from its first step once more. */
  again(): void {
    this.last = performance.now()
    this.steps = [{ name: 'process', at: this.last }]
    this.late = { ticks: 0, sum: 0, most: 0 }
  }

  step(name: StartStep): void {
    this.steps.push({ name, at: performance.now() })
  }

  get at(): StartStep {
    return this.steps.at(-1)!.name
  }

  stop(): void {
    if (this.ended !== undefined) return
    this.tick()
    this.ended = this.last
    clearInterval(this.timer)
  }

  told(): string {
    if (this.ended === undefined) this.tick()
    const end = this.ended ?? this.last
    const steps = this.steps.map(({ name, at }, index) => `${name} ${Math.round((this.steps[index + 1]?.at ?? end) - at)} ms`)
    const { ticks, sum, most } = this.late
    return `${Math.round(end - this.steps[0]!.at)} ms (${steps.join(', ')}; the event loop was ${Math.round(sum / Math.max(ticks, 1))} ms late on average, ${Math.round(most)} ms at most)`
  }

  private tick(): void {
    const now = performance.now()
    const late = Math.max(0, now - this.last - TICK_MS)
    this.last = now
    this.late = { ticks: this.late.ticks + 1, sum: this.late.sum + late, most: Math.max(this.late.most, late) }
  }
}

type LaunchContext = BrowserType['launchPersistentContext']

interface LauncherDeps {
  env: () => NodeJS.ProcessEnv
  log: (line: string) => void
  /** Playwright's own (tests). */
  open?: LaunchContext
}

/** Starts the headless Chromium of a project on its profile. */
export class Launcher {
  private sandbox = true

  constructor(private readonly deps: LauncherDeps) {}

  /**
   * The first launch tries Chromium's sandbox; where the system refuses it (a container, a locked down Linux) the browser
   * goes without. One that ran out of time was not refused: another try would only double the wait, and one that came up
   * would leave the browser without its sandbox.
   */
  async launch(project: string, { profile, executable, downloadsPath, flags = [] }: { profile: string; executable: string; downloadsPath: string; flags?: string[] }, clock: StartClock): Promise<BrowserContext> {
    // Loaded only here: most installs never open a page.
    const open: LaunchContext = this.deps.open ?? (await import('playwright-core').then(({ chromium }) => chromium.launchPersistentContext.bind(chromium)))
    const attempt = async (chromiumSandbox: boolean) => {
      clock.again()
      const forget = whenSpawned(profile, () => clock.step('connection'))
      try {
        return await open(profile, {
          executablePath: executable,
          headless: true,
          chromiumSandbox,
          // A capture takes a tab's sound only where the browser is not muted (BTN-2481), and it is played on no speakers
          // of this machine.
          args: [...flags, '--disable-audio-output'],
          ignoreDefaultArgs: ['--mute-audio'],
          // The library's own default is the whole environment, credentials included.
          env: definedOnly(this.deps.env()),
          handleSIGINT: false,
          handleSIGTERM: false,
          handleSIGHUP: false,
          acceptDownloads: true,
          downloadsPath,
          viewport: VIEWPORT,
          timeout: LAUNCH_MS,
        })
      } catch (error) {
        this.deps.log(`browser: ${project}: it did not start ${chromiumSandbox ? 'with' : 'without'} the sandbox: stopped at ${clock.at} after ${clock.told()}: ${reasonInOneLine(error)}`)
        throw error
      } finally {
        forget()
      }
    }
    try {
      if (!this.sandbox) return await attempt(false)
      try {
        return await attempt(true)
      } catch (error) {
        if ((error as Error).name === 'TimeoutError') throw error
      }
      const context = await attempt(false)
      this.deps.log("browser: this system does not allow Chromium's sandbox, the browser runs without it")
      this.sandbox = false
      return context
    } catch {
      throw new BrowserRefused("the browser did not start: the reason is in Even Keel's log. Tell the user")
    }
  }
}

/** Tells when the browser on `profile` has its process: Playwright says nothing until it is ready. Returns what stops it. */
function whenSpawned(profile: string, tell: () => void): () => void {
  let over = false
  const made = (message: unknown) => {
    const child = (message as { process: ChildProcess }).process
    // The channel speaks before the process has its command.
    child.once('spawn', () => {
      if (!over && child.spawnargs.includes(`--user-data-dir=${profile}`)) tell()
    })
  }
  subscribe('child_process', made)
  return () => {
    over = true
    unsubscribe('child_process', made)
  }
}

/** Playwright's error in one line, without the colours and the browser's fifty flags. */
function reasonInOneLine(error: unknown): string {
  return (error as Error).message
    .replace(/\u001b\[\d+m/g, '')
    .replace(/ --[\w-]+(=\S*)?/g, '')
    .replace(/\s*\n\s*/g, ' ')
    .slice(0, LONGEST_REASON)
}

export async function pidOf(context: BrowserContext): Promise<number | undefined> {
  try {
    const session = await context.browser()!.newBrowserCDPSession()
    const { processInfo } = await session.send('SystemInfo.getProcessInfo')
    await session.detach()
    return processInfo.find((each) => each.type === 'browser')?.id
  } catch {
    return undefined
  }
}

function definedOnly(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((each): each is [string, string] => each[1] !== undefined))
}
