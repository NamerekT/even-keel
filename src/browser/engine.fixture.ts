import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright-core'
import { engineIn } from './engine.js'
import { settleOsPassword } from './local-state.js'

function browsersDir(): string {
  const named = process.env.PLAYWRIGHT_BROWSERS_PATH
  if (named !== undefined && named !== '') return named
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'ms-playwright')
  return process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches', 'ms-playwright') : join(homedir(), '.cache', 'ms-playwright')
}

/**
 * The real Chromium the browser's tests run on: `npx playwright-core install chromium --no-shell`. CI has to
 * have it, a workstation without it skips them.
 */
export function testEngine(): string | undefined {
  const found = engineIn(browsersDir())
  if (found === undefined && process.env.CI) throw new Error(`no Chromium in ${browsersDir()}: run npx playwright-core install chromium --no-shell`)
  return found
}

/** A bare browser of the tests. Never `chromium.launch`: on Windows its fresh profile is a failed logon of the user each time (`local-state.ts`). */
export async function launchEngine(engine: string, options: { args?: string[]; ignoreDefaultArgs?: string[] } = {}): Promise<Browser> {
  const dir = mkdtempSync(join(tmpdir(), 'even-keel-engine-'))
  settleOsPassword(dir)
  const browser = (await chromium.launchPersistentContext(dir, { executablePath: engine, chromiumSandbox: false, ...options })).browser()!
  browser.once('disconnected', () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  return browser
}

/** A browser whose every address is the project's own; no secret is kept, and the sessions have no folder. */
export const ALL_FREE = { folder: () => undefined, addresses: { placeOf: async () => 'free' as const }, rules: () => ({ own: [], allowed: [] }), asks: () => ({ open: true, press: true, send: true, file: true }), risky: () => [], unattended: () => false, secret: async () => ({ kind: 'missing' as const }) }

export interface Site {
  origin: string
  close(): Promise<void>
}

/** A local site of whole pages by their path; an unknown path is a 404. */
export async function site(pages: Record<string, string | ((req: IncomingMessage, res: ServerResponse) => void)>): Promise<Site> {
  const server = createServer((req, res) => {
    const page = pages[new URL(req.url ?? '/', 'http://localhost').pathname]
    if (typeof page === 'function') return page(req, res)
    res.writeHead(page === undefined ? 404 : 200, { 'content-type': 'text/html; charset=utf-8' }).end(page ?? 'nothing here')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
