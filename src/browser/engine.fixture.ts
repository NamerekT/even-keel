import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright-core'
import { engineIn } from './engine.js'
import { settleOsPassword } from './local-state.js'

export function browsersDir(): string {
  const named = process.env.PLAYWRIGHT_BROWSERS_PATH
  if (named !== undefined && named !== '') return named
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'ms-playwright')
  return process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches', 'ms-playwright') : join(homedir(), '.cache', 'ms-playwright')
}

/**
 * The real Chromium the browser's tests run on: `npx playwright-core install chromium --no-shell`. CI has to
 * have it (`test/browser-engine.ts` brings it to a GitHub runner that lacks it), a workstation without it skips them.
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
  // The picture of the first window after the start comes out stretched on macOS, or is not taken (BTN-2690).
  if (process.platform === 'darwin') {
    const first = await browser.newContext()
    await (await first.newPage()).screenshot().catch(() => {})
    await first.close()
  }
  return browser
}

export interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}

/** Where each colour lies on a picture: the box around its pixels, `undefined` when there are none. JPEG shifts a colour a little. */
export async function boundsOf(browser: Browser, picture: Buffer, colors: readonly (readonly [number, number, number])[]): Promise<(Bounds | undefined)[]> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    const found = await page.evaluate<(Bounds | null)[]>(`(async () => {
      const image = new Image()
      image.src = 'data:image/jpeg;base64,${picture.toString('base64')}'
      await image.decode()
      const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')
      canvas.drawImage(image, 0, 0)
      const { data } = canvas.getImageData(0, 0, image.width, image.height)
      return ${JSON.stringify(colors)}.map((color) => {
        let box = null
        for (let at = 0; at < data.length; at += 4) {
          if (color.some((part, index) => Math.abs(data[at + index] - part) > 60)) continue
          const x = (at / 4) % image.width, y = Math.floor(at / 4 / image.width)
          box ??= { left: x, top: y, right: x + 1, bottom: y + 1 }
          box = { left: Math.min(box.left, x), top: box.top, right: Math.max(box.right, x + 1), bottom: y + 1 }
        }
        return box
      })
    })()`)
    return found.map((each) => each ?? undefined)
  } finally {
    await context.close()
  }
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
