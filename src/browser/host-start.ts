import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Capture, captureRoom } from './capture.js'
import { captureFlags } from './capture-page.js'
import type { Consents } from './consents.js'
import { watchDownloads, type DownloadWatch } from './downloads.js'
import { Gate } from './gate.js'
import { Hidden } from './hidden.js'
import { readCookies } from './host-helpers.js'
import type { BrowsersDeps, Running } from './host-types.js'
import { pidOf, type Launcher, type StartClock } from './launch.js'
import { killBrowser, type RunningBrowsers } from './left.js'
import { KEEP_PROPERTIES } from './mirror-states.js'
import { guardPipe, LIMITS } from './pipe.js'
import { reasonOf } from './steps.js'
import { within } from './wait.js'

export const CLOSE_MS = 5_000
export const COOKIES_FILE = 'session-cookies.json'

/** What of `Browsers` a start of a project's browser needs. */
export interface StartHost {
  deps: BrowsersDeps
  launcher: Launcher
  consents: Consents
  left: RunningBrowsers
  now(): number
  /** The largest file a page gives. */
  downloadLimit: number
  /** The browser is closed, by itself or not. */
  closed(project: string, browser: Running): void
}

/** Writes the cookies the browser would drop as it closes into its profile. */
export async function keepCookies(deps: BrowsersDeps, profile: string, browser: Running): Promise<void> {
  if (deps.context !== undefined) return
  try {
    // Chromium drops these when it closes, and with them the sign-ins made without "remember me".
    const cookies = JSON.stringify((await browser.context.cookies()).filter((each) => each.expires === -1))
    if (cookies === browser.cookies) return
    const file = join(profile, COOKIES_FILE)
    writeFileSync(file, cookies, { mode: 0o600 })
    chmodSync(file, 0o600)
    browser.cookies = cookies
  } catch {
    // The browser is gone or its profile is: the cookies of the last look stay.
  }
}

/** Closes the project's browser, killing one that does not close by itself. */
export async function shutBrowser({ deps, left }: { deps: BrowsersDeps; left: RunningBrowsers }, project: string, profile: string, browser: Running): Promise<void> {
  await within(keepCookies(deps, profile, browser), CLOSE_MS)
  const closed = await within(browser.context.close().then(() => true, () => true), CLOSE_MS)
  if (closed !== true && browser.pid !== undefined) {
    deps.log(`browser: ${project}: it did not close in ${CLOSE_MS / 1000} s, ending pid ${browser.pid}`)
    await killBrowser({ pid: browser.pid }, deps.log)
  }
  await browser.recorded
  left.drop(project)
  deps.log(`browser: ${project}: closed`)
}

/** Launches the project's browser, or takes the given one, and stands its guard over it. */
export async function startBrowser(host: StartHost, project: string, { profile, executable, downloadsPath }: { profile: string; executable: string; downloadsPath: string }, clock: StartClock): Promise<Running> {
  const { deps } = host
  const given = deps.context
  const context = given === undefined ? await host.launcher.launch(project, { profile, executable, downloadsPath, flags: captureFlags(join(deps.dir, 'capture')) }, clock) : await given(project, downloadsPath)
  const { addresses, rules, asks, risky, unattended, secret } = deps
  const hidden = new Hidden()
  let gate: Gate
  let downloads: DownloadWatch
  try {
    const longest = deps.messageLimit ?? LIMITS.message
    if (given === undefined) guardPipe(context, () => deps.log(`browser: ${project}: ended, a page made it send a message longer than ${longest / 1024 / 1024} MB`), longest)
    clock.step('downloads')
    downloads = await watchDownloads(context, downloadsPath, host.downloadLimit)
    await context.addInitScript({ content: KEEP_PROPERTIES })
    clock.step('gate')
    gate = await Gate.on(context, { addresses, consents: host.consents, rules: () => rules(project), asks, words: risky, unattended, now: () => host.now(), secret, scrub: (text) => hidden.scrub(text) })
  } catch (error) {
    deps.log(`browser: ${project}: it did not start: stopped at ${clock.at} after ${clock.told()}: ${reasonOf(error)}`)
    // A browser nobody watches opens nothing.
    await within(context.close().catch(() => {}), CLOSE_MS)
    throw error
  }
  clock.step('cookies')
  const saved = given === undefined ? readCookies(join(profile, COOKIES_FILE)) : []
  if (saved.length > 0) await context.addCookies(saved).catch(() => deps.log(`browser: ${project}: the kept session cookies were not taken`))
  const pid = await pidOf(context)
  const browser: Running = {
    context,
    anchor: context.pages()[0],
    hidden,
    capture:
      given === undefined
        ? new Capture(() => captureRoom(context, (page) => (browser.behind = page)), deps.log)
        : deps.captures && new Capture(deps.captures, deps.log),
    behind: undefined,
    gate,
    downloads,
    tabs: new Map(),
    pid,
    recorded: pid === undefined ? Promise.resolve() : host.left.write(project, pid).catch(() => {}),
    cookies: JSON.stringify(saved),
  }
  context.on('close', () => host.closed(project, browser))
  deps.log(`browser: ${project}: started${pid === undefined ? '' : `, pid ${pid}`}, in ${clock.told()}`)
  return browser
}
