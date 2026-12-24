import type { BrowserContext } from 'playwright-core'
import { BrowserRefused } from './engine.js'

const LAUNCH_MS = 20_000
export const VIEWPORT = { width: 1280, height: 800 }

/** Starts the headless Chromium of a project on its profile. */
export class Launcher {
  private sandbox = true

  constructor(private readonly deps: { env: () => NodeJS.ProcessEnv; log: (line: string) => void }) {}

  /** The first launch tries Chromium's sandbox; where the system refuses it (a container, a locked down Linux) the browser goes without. */
  async launch(profile: string, executable: string, downloadsPath: string): Promise<BrowserContext> {
    // Loaded only here: most installs never open a page.
    const { chromium } = await import('playwright-core')
    const launch = (chromiumSandbox: boolean) =>
      chromium.launchPersistentContext(profile, {
        executablePath: executable,
        headless: true,
        chromiumSandbox,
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
    if (this.sandbox) {
      try {
        return await launch(true)
      } catch {
        // Told below, once it is known that the sandbox was the reason.
      }
    }
    try {
      const context = await launch(false)
      if (this.sandbox) this.deps.log("browser: this system does not allow Chromium's sandbox, the browser runs without it")
      this.sandbox = false
      return context
    } catch (error) {
      this.deps.log(`browser: it did not start: ${(error as Error).message.slice(0, 1_000)}`)
      throw new BrowserRefused("the browser did not start: the reason is in Even Keel's log. Tell the user")
    }
  }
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
